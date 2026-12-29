// `qualitylayer factory runs [<ref>] [--all-repos]`: pinned runs here, or in every registered
// repository.
import type { Ctx, Result } from "../../ctx.ts"
import { factoryRunsAcrossRepos } from "../../server/factory-control.ts"
import { positionalArgs } from "./factory-cli-shared.ts"
import { repoAt } from "./factory-control-cmds.ts"

type Run = Awaited<ReturnType<typeof factoryRunsAcrossRepos>>["runs"][number]

/** What an automation did in this run: its pull requests, then what it asks the person. */
function automationLines({ prs, escalations }: NonNullable<Run["automationRun"]>): string {
  return [
    ...prs.map((p) => `\n  ${p.repository} #${p.number} · ${p.build} · ${p.approval}`),
    ...escalations.map((e) => `\n  Escalation · ${e.question}`),
  ].join("")
}

const standing = (r: Run): string =>
  r.archived ? "  (closed)" : r.waitingOnHuman ? "  (waiting for you)" : ""

const thousands = (tokens: number): string => `${Math.round(tokens / 1000)}k`

/** What the run cost: its working time and its tokens, new ones (what the agents wrote among them) and cached. */
function spent({ usage }: Run): string {
  if (!usage || usage.tokens === 0) return ""
  const { ms, tokens, cached, output = 0 } = usage
  const wrote = output > 0 ? ` (${thousands(output)} output)` : ""
  return `  ${Math.max(1, Math.round(ms / 60_000))} min, ${thousands(tokens - cached)} new${wrote} and ${thousands(cached)} cached tokens`
}

const runLine = (r: Run): string =>
  `${r.factoryId}  ${r.projectName}  ${r.title}  ${r.stage}${standing(r)}${spent(r)}` +
  (r.automationRun ? automationLines(r.automationRun) : "")

export async function handleRuns(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const ref = positionalArgs(args, [])[0]
  const allRepos = args.includes("--all-repos")
  let projectId: string | undefined
  if (!allRepos) {
    const repo = await repoAt(ctx)
    if (!repo.ok) return repo
    projectId = repo.data.projectId
  }
  const data = await factoryRunsAcrossRepos(ctx, {
    ...(ref ? { factoryId: ref } : {}),
    ...(projectId ? { projectId } : {}),
  })
  return {
    ok: true,
    data,
    terminalText:
      data.runs.length === 0 ? "No factory runs yet." : data.runs.map(runLine).join("\n"),
  }
}
