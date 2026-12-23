// The scheduled run log and its optional pages share one writer and one retention window.
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { AutomationRun } from "../../factory-contracts.ts"
import { factoryRunsDir } from "../factory-runtime/paths.ts"

const pathFor = (ctx: Ctx, id: string) => join(factoryRunsDir(ctx, id), "automation-runs.jsonl")
export async function readAutomationRuns(ctx: Ctx, projectId: string): Promise<AutomationRun[]> {
  const path = pathFor(ctx, projectId)
  if (!(await ctx.fs.exists(path))) return []
  const runs: AutomationRun[] = []
  for (const line of (await ctx.fs.readFile(path)).split("\n")) {
    if (!line) continue
    try {
      const record = JSON.parse(line)
      if (
        record?.projectId === projectId &&
        record.dispatchMode === "run-log" &&
        Array.isArray(record.prs) &&
        Array.isArray(record.escalations)
      )
        runs.push(record)
    } catch {
      /* Ignore incomplete lines from an interrupted older writer. */
    }
  }
  return runs
}
const PAGE_LIMIT = 512 * 1024
const RUN_ID = /^[a-f0-9-]{36}$/
const pagesDir = (ctx: Ctx, project: string) => join(factoryRunsDir(ctx, project), "pages")
const pagePath = (ctx: Ctx, run: AutomationRun) =>
  join(pagesDir(ctx, run.projectId), `${run.runId}.html`)

export async function readReportPage(ctx: Ctx, project: string, id: string) {
  if (!RUN_ID.test(id)) return null
  const run = (await readAutomationRuns(ctx, project)).find((row) => row.runId === id)
  if (!run?.hasPage) return null
  const path = pagePath(ctx, run)
  try {
    const html = ctx.fs.readRegularFile
      ? new TextDecoder().decode(await ctx.fs.readRegularFile(path, PAGE_LIMIT))
      : await ctx.fs.readFile(path)
    return html.trim() && Buffer.byteLength(html) <= PAGE_LIMIT ? html : null
  } catch {
    return null
  }
}

async function savePage(ctx: Ctx, record: AutomationRun, html?: string) {
  if (html?.trim() && Buffer.byteLength(html) <= PAGE_LIMIT) {
    try {
      await ctx.fs.mkdir(pagesDir(ctx, record.projectId))
      await ctx.fs.atomicWrite(pagePath(ctx, record), html, { mode: 0o600 })
      record.hasPage = true
    } catch {
      // The short report still belongs in Runs when its optional page cannot be saved.
    }
  }
}

function retainedLines(rows: AutomationRun[]) {
  const lines: string[] = []
  let bytes = 0
  for (const row of rows.slice(-250).reverse()) {
    const line = JSON.stringify(row)
    bytes += Buffer.byteLength(line) + 1
    if (bytes > 4 * 1024 * 1024) break
    lines.push(line)
  }
  return lines.reverse()
}

export async function saveReport(ctx: Ctx, record: AutomationRun, html?: string) {
  const path = pathFor(ctx, record.projectId)
  await ctx.fs.mkdir(factoryRunsDir(ctx, record.projectId))
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const rows = await readAutomationRuns(ctx, record.projectId)
    await savePage(ctx, record, html)
    rows.push(record)
    const lines = retainedLines(rows)
    try {
      if (!lines.length) throw Error("Automation result exceeded the run log limit.")
      await ctx.fs.atomicWrite(path, `${lines.join("\n")}\n`, { mode: 0o600 })
    } catch (error) {
      if (record.hasPage) await ctx.fs.remove(pagePath(ctx, record)).catch(() => {})
      throw error
    }
    for (const expired of rows.slice(0, rows.length - lines.length)) {
      if (expired.hasPage && RUN_ID.test(expired.runId))
        await ctx.fs.remove(pagePath(ctx, expired)).catch(() => {})
    }
  })
}
