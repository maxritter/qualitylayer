// Jira sync. QualityLayer holds no Jira credential:
// - By default it writes the sync summary and hands it to the agent, which posts it with its own
//   Jira tools (the person can also copy it).
// - A hand-written `~/.qualitylayer/projects/<repoId>/jira.local.json` with `"authMode": "cli"` lets
//   QualityLayer post through the person's own signed-in `acli` or `jira`. Only the site, mode and
//   program are taken from that file; anything else in it is ignored.

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { folderDoc } from "../docs/names.ts"
import { projectRuntimeDir } from "../paths.ts"
import { readPullRequestRecord } from "../ship/pr-record.ts"
import { drawnLead } from "../stop/lead.ts"
import { readEvents, type Task } from "../task/store.ts"
import { postJiraByCli } from "./jira-sync-transport.ts"
import { parseTicketLink } from "./links.ts"

export type JiraLocalConfig = {
  baseUrl: string
  authMode: "cli" | "agent"
  cliProgram?: "acli" | "jira"
}

export type JiraSyncReceipt = {
  ticketKey: string
  ticketUrl: string
  mode: "direct-cli"
  at: number
}

const jiraConfigPath = (ctx: Ctx, repoId: string) =>
  join(projectRuntimeDir(ctx, repoId), "jira.local.json")
const jiraReceiptPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "jira-sync.json")

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined
}

function stripTrailingSlashes(value: string): string {
  let end = value.length
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1
  return value.slice(0, end)
}

export async function readJiraLocalConfig(
  ctx: Ctx,
  repoId: string,
): Promise<JiraLocalConfig | null> {
  try {
    const raw = JSON.parse(
      await ctx.fs.readFile(jiraConfigPath(ctx, repoId)),
    ) as Partial<JiraLocalConfig>
    const rawBaseUrl = nonEmptyString(raw.baseUrl)
    const baseUrl = rawBaseUrl ? stripTrailingSlashes(rawBaseUrl) : ""
    if (!baseUrl) return null
    return {
      baseUrl,
      authMode: raw.authMode === "cli" ? "cli" : "agent",
      ...(raw.cliProgram === "acli" || raw.cliProgram === "jira"
        ? { cliProgram: raw.cliProgram }
        : {}),
    }
  } catch {
    return null
  }
}

function sameHost(baseUrl: string, host: string): boolean {
  try {
    return new URL(baseUrl).hostname.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

function extractLeadLine(markdown: string): string {
  const lines = markdown
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("#") && !l.startsWith("<!--"))
  return lines[0]?.slice(0, 240) ?? ""
}

/** Build the structured QualityLayer → Jira write-back Markdown summary from canonical task records. */
export async function buildJiraSyncPayload(
  ctx: Ctx,
  task: Task,
  ticket: { key: string; url: string },
): Promise<{ key: string; url: string; markdown: string }> {
  const verifyPath = join(task.dir, folderDoc("verify"))
  const planPath = join(task.dir, folderDoc("plan"))
  const verifyMd = (await ctx.fs.exists(verifyPath)) ? await ctx.fs.readFile(verifyPath) : ""
  const planMd = (await ctx.fs.exists(planPath)) ? await ctx.fs.readFile(planPath) : ""
  const summary =
    (await drawnLead(ctx, task)) ||
    extractLeadLine(verifyMd) ||
    extractLeadLine(planMd) ||
    task.title
  const events = await readEvents(ctx, task)
  const amendments = events
    .filter((e) => e.event === "plan_amended" && typeof e.note === "string")
    .map((e) => `- ${String(e.note)}`)
  const pr = await readPullRequestRecord(ctx, task).catch(() => null)

  const lines = [
    `### QualityLayer sync · ${task.title} (${ticket.key})`,
    "",
    `**Summary / Release note:** ${summary}`,
    `**Stage:** ${task.stage}${task.branch ? ` · Branch \`${task.branch}\`` : ""}`,
  ]
  if (amendments.length > 0) {
    lines.push("", "**Scope & Acceptance Criteria updates:**", ...amendments)
  }
  if (pr?.url) {
    lines.push("", `**Pull request:** ${pr.url} (${pr.state ?? "open"})`)
  }
  return { key: ticket.key, url: ticket.url, markdown: lines.join("\n") }
}

/** The task's summary for the Jira issue `link` names: posted, or handed back for the agent to post. */
export async function syncTaskToJira(ctx: Ctx, task: Task, link: unknown) {
  const parsed = typeof link === "string" ? parseTicketLink(link) : null
  if (parsed?.kind !== "jira")
    return err({ code: "bad_args", message: "Provide a valid Jira issue URL to sync." })
  const ticket = { key: parsed.ref, url: parsed.url, host: parsed.host }
  const result = await postJiraSync(ctx, task, ticket)
  return result.ok ? ok({ ...result.data, ticket }) : result
}

/** Post a structured update to Jira through the person's own CLI, or return agent-delegation payload. */
export async function postJiraSync(
  ctx: Ctx,
  task: Task,
  ticket: { key: string; url: string; host: string },
): Promise<
  Result<{
    mode: "direct-cli" | "agent"
    receipt?: JiraSyncReceipt
    markdown: string
  }>
> {
  const payload = await buildJiraSyncPayload(ctx, task, ticket)
  const config = await readJiraLocalConfig(ctx, task.repoId)
  const direct = config !== null && sameHost(config.baseUrl, ticket.host)
  if (!direct || config.authMode !== "cli") {
    return ok({ mode: "agent", markdown: payload.markdown })
  }
  const posted = await postJiraByCli(ctx, config, ticket, payload.markdown)
  if (!posted.ok) return posted
  await ctx.fs.atomicWrite(jiraReceiptPath(task), `${JSON.stringify(posted.data, null, 2)}\n`)
  return ok({ mode: posted.data.mode, receipt: posted.data, markdown: payload.markdown })
}
