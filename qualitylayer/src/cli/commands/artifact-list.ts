// `qualitylayer artifact list`.

import { dirname, join } from "node:path"
import { LASTING_ARTIFACTS } from "../../core/artifact/format.ts"
import { listLasting } from "../../core/artifact/lasting.ts"
import {
  type ArtifactHome,
  artifactPath,
  commentsHolder,
  listArtifacts,
} from "../../core/artifact/store.ts"
import {
  summaryOf,
  targetOf,
  tokenDrift,
  unlimitedDriftBudget,
} from "../../core/artifact/token-drift.ts"
import { folderDoc } from "../../core/docs/names.ts"
import { readComments } from "../../core/gate/comments.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { inventoryCmd } from "./artifact-inventory.ts"
import { withTheirsQuoted } from "./artifact-list-received.ts"
import {
  type ArtifactFlags,
  badArgs,
  projectHome,
  taskHome,
  type Where,
} from "./artifact-shared.ts"

type TokenReader = (
  root: string,
  page: string,
  folder: boolean,
) => Promise<ReturnType<typeof summaryOf>>

async function docText(ctx: Ctx, task: Task): Promise<string> {
  const path = join(task.dir, folderDoc("plan"))
  return (await ctx.fs.exists(path)) ? ctx.fs.readFile(path) : ""
}

async function shapeHomeRow(
  d: Awaited<ReturnType<typeof listArtifacts>>[number],
  home: ArtifactHome,
  repoRoot: string,
  tokensOf: TokenReader,
) {
  return {
    name: d.name,
    scope: d.scope,
    file: d.file,
    title: d.title,
    purpose: d.purpose,
    ...(d.changed !== null ? { changed: d.changed } : {}),
    updated: d.updated,
    comments: d.comments,
    ...(d.inPlan === true ? { in_plan: true } : {}),
    ...(d.showMe === true ? { show_me: true } : {}),
    ...(d.pages !== undefined ? { pages: d.pages.map((p) => p.page) } : {}),
    ...(d.draftOn !== undefined
      ? {
          draft_on: {
            artifact: d.draftOn.artifact,
            ...(d.draftOn.page !== undefined ? { page: d.draftOn.page } : {}),
          },
        }
      : {}),
    sections: d.sections.map((s) => s.label),
    tokens: await tokensOf(
      home.root ?? repoRoot,
      artifactPath(home, d.file) ?? "",
      d.pages !== undefined,
    ),
  }
}

async function shapeHomeRows(ctx: Ctx, at: Where, home: ArtifactHome, tokensOf: TokenReader) {
  const entries = await listArtifacts(ctx, home, {
    stepPages: true,
    comments: home.scope === "project" ? [] : await readComments(ctx, commentsHolder(ctx, home)),
    ...(home.scope === "task" && at.task !== null ? { plan: await docText(ctx, at.task) } : {}),
  })
  return Promise.all(entries.map((entry) => shapeHomeRow(entry, home, at.repo.root, tokensOf)))
}

async function listLastingRows(
  at: Where,
  matches: (row: { name: string; title?: string }) => boolean,
  tokensOf: TokenReader,
) {
  // The project's lasting artifacts (`.qualitylayer/artifacts/`): read one's pages with its files, draft
  // on one with `artifact new <name> --on <artifact>[/<page>[,<page>…]]`.
  const root = at.task?.repoRoot ?? at.repo.root
  const listed = await listLasting(root)
  const lastingPage = new Map(
    listed.flatMap((each) =>
      each.ok
        ? [[each.name, join(each.read.dir, each.read.config.entry ?? each.read.pages[0] ?? "")]]
        : [],
    ),
  )
  const lasting = listed.map((each) =>
    each.ok
      ? {
          name: each.name,
          scope: "lasting",
          file: `${each.read.folder}/${each.read.config.entry ?? each.read.pages[0]}`,
          // The form a Plan marker names this page in (`<!-- ql:artifact … -->`).
          marker: `${LASTING_ARTIFACTS}/${each.name}/${each.read.config.entry ?? each.read.pages[0]}`,
          title: each.read.config.title,
          purpose: each.read.config.purpose,
          entry: each.read.pages[0],
          pages: each.read.pages,
          folder: each.read.folder,
          ...(each.read.config.claudeDesign !== undefined
            ? { claude_design: each.read.config.claudeDesign }
            : {}),
        }
      : {
          name: each.name,
          scope: "lasting",
          file: `${LASTING_ARTIFACTS}/${each.name}/artifact.json`,
          broken: true,
          reason: each.reason,
        },
  )
  return Promise.all(
    lasting.filter(matches).map(async (row) => {
      const page = lastingPage.get(row.name)
      return page === undefined || "broken" in row
        ? row
        : { ...row, tokens: await tokensOf(root, page, true) }
    }),
  )
}

function toCompactRow(row: Record<string, unknown>) {
  const tokens = row.tokens as { state?: string } | undefined
  return {
    name: row.name,
    scope: row.scope,
    file: row.file,
    ...(row.marker ? { marker: row.marker } : {}),
    ...(row.title ? { title: row.title } : {}),
    ...(row.purpose ? { purpose: row.purpose } : {}),
    ...(row.words ? { from_someone_else: true, words: row.words } : {}),
    ...(row.broken ? { broken: true, reason: row.reason } : {}),
    // A page the design file does not apply to says nothing.
    ...(tokens !== undefined && tokens.state !== "n/a" ? { tokens } : {}),
  }
}

export async function listCmd(ctx: Ctx, at: Where, flags: ArtifactFlags): Promise<Result<unknown>> {
  if (
    flags.name === true ||
    (flags.compact !== undefined && flags.compact !== true) ||
    (flags.lasting !== undefined && flags.lasting !== true)
  )
    return badArgs(
      "usage: qualitylayer artifact list [--project] [--task <slug>] [--lasting] [--name <name or title>] [--compact] [--all] [--deleted]",
    )
  const query = typeof flags.name === "string" ? flags.name.trim().toLowerCase() : ""
  const matches = (row: { name: string; title?: string }) =>
    !query || `${row.name} ${row.title ?? ""}`.toLowerCase().includes(query)
  if (flags.all !== undefined || flags.deleted !== undefined)
    return inventoryCmd(ctx, at, flags, matches)
  // Each page's design tokens against the project's design file.
  const budget = unlimitedDriftBudget()
  const tokensOf: TokenReader = async (root, page, folder) =>
    summaryOf(
      await tokenDrift(ctx, targetOf(root, page, folder ? { dir: dirname(page) } : undefined), {
        budget,
      }),
    )
  const theirs = <T extends { name: string; scope: string }>(rows: T[]) =>
    withTheirsQuoted(ctx, at.repo.id, rows, at.task?.slug)
  const lastingRows = await theirs(await listLastingRows(at, matches, tokensOf))
  const projectRows =
    flags.lasting === true
      ? []
      : await theirs((await shapeHomeRows(ctx, at, projectHome(at.repo), tokensOf)).filter(matches))
  const taskRows =
    flags.lasting === true || at.task === null
      ? []
      : await theirs((await shapeHomeRows(ctx, at, taskHome(at.task), tokensOf)).filter(matches))
  if (flags.compact === true)
    return ok({ artifacts: [...lastingRows, ...projectRows, ...taskRows].map(toCompactRow) })
  return ok({
    ...(at.task !== null && flags.lasting !== true
      ? { task: at.task.slug, task_artifacts: taskRows }
      : {}),
    ...(flags.lasting !== true ? { project_artifacts: projectRows } : {}),
    lasting_artifacts: lastingRows,
  })
}
