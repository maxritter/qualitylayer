// `qualitylayer artifact show`.

import { basename, join } from "node:path"
import { stampFolder } from "../../core/artifact/pack.ts"
import {
  type ArtifactFile,
  type ArtifactHome,
  commentsHolder,
  projectArtifactsRuntime,
} from "../../core/artifact/store.ts"
import { folderDoc } from "../../core/docs/names.ts"
import { networkUses } from "../../core/docs/visuals.ts"
import { artifactComments } from "../../core/gate/comments.ts"
import { approvalCurrent } from "../../core/gate/revision.ts"
import { registerProject } from "../../core/task/store.ts"
import { textFence } from "../../core/terminal/render.ts"
import { sketch } from "../../core/terminal/sketch.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { appCmd, artifactAppRoute } from "./app.ts"
import { blankNotice, LOOKS_WITHIN_S } from "./artifact-blank.ts"
import { formatShowMessage, isTerminalShow, type TerminalShowView } from "./artifact-render.ts"
import {
  type ArtifactFlags,
  badArgs,
  closedTask,
  locateArtifact,
  pageOf,
  type Where,
} from "./artifact-shared.ts"
import { shotCmd } from "./artifact-shot.ts"
import { keepShown } from "./artifact-versions.ts"

async function renderTerminalShow(
  ctx: Ctx,
  at: Where,
  name: string,
  html: string,
  flags: ArtifactFlags,
): Promise<TerminalShowView> {
  let rendered = html
  let picture: string | undefined
  let guidance: string | undefined
  try {
    const shot = await shotCmd(
      ctx,
      at,
      name,
      {
        ...(flags.project === true ? { project: true } : {}),
        ...(flags.page === undefined ? {} : { page: flags.page }),
      },
      {
        onRendered: (page) => {
          rendered = page
        },
        budget: { timeoutMs: LOOKS_WITHIN_S * 1000 },
      },
    )
    if (shot.ok) picture = String((shot.data as { picture: string }).picture)
    else guidance = shot.error.message
  } catch (cause) {
    guidance = `The artifact screenshot could not be drawn: ${cause instanceof Error ? cause.message : String(cause)}`
  }
  const drawn = sketch(rendered)
  const view: TerminalShowView = {
    printed: textFence(drawn),
    ...(picture ? { picture } : {}),
    ...(guidance ? { guidance } : {}),
  }
  if (drawn === "No visible elements.")
    view.guidance = `The page builds its controls with JavaScript; a rendered sketch needs Chrome or Chromium. ${guidance ?? "The page did not produce visible content."}`
  return view
}

async function finalizeShow(
  ctx: Ctx,
  at: Where,
  found: { home: ArtifactHome; entry: ArtifactFile; lasting?: { dir: string } },
  input: {
    name: string
    flags: ArtifactFlags
    route: string | null
    shownUpdated: number
    revision: string
    pageRevision?: string
    unbound: boolean
    version: { version?: number; earlier?: string[] }
  },
): Promise<Result<unknown>> {
  const { home, entry, lasting } = found
  const { name, flags, route, shownUpdated, revision, pageRevision, unbound } = input
  const changed = typeof flags.changed === "string" ? flags.changed : undefined
  // The App hears of it through a file it watches, wherever the artifact lives.
  const runtime = projectArtifactsRuntime(ctx, at.repo.id)
  await ctx.fs.mkdir(runtime)
  await ctx.fs.writeFile(
    join(runtime, "shown.json"),
    `${JSON.stringify({ file: entry.file, path: entry.path, at: ctx.clock.now() }, null, 2)}\n`,
  )
  if (home.scope === "project") await registerProject(ctx, at.repo)
  const comments = await artifactComments(ctx, commentsHolder(ctx, home), entry.file)
  const fresh = comments.filter((c) => c.delivered !== true).length
  const html = await ctx.fs.readFile(entry.path)
  const network = networkUses(html)
  const source = {
    html_written: lasting === undefined && changed !== undefined,
    timestamp_touched: lasting === undefined && ctx.fs.touch !== undefined,
    reread_required: lasting === undefined && (changed !== undefined || ctx.fs.touch !== undefined),
  }
  const terminal = await isTerminalShow(ctx, at, flags)
  const until = Date.now() + LOOKS_WITHIN_S * 1000
  const terminalView = terminal ? await renderTerminalShow(ctx, at, name, html, flags) : undefined
  const opened =
    !terminal && flags.open === true && route !== null ? await appCmd(ctx, [route]) : null
  if (opened !== null && !opened.ok) return opened
  const blank = await blankNotice(ctx, at, { home, entry }, until)
  return ok({
    artifact: entry.name,
    file: entry.file,
    ...(flags.page !== undefined ? { page: basename(entry.path) } : {}),
    path: entry.path,
    updated: shownUpdated,
    ...input.version,
    revision,
    ...(pageRevision !== undefined ? { page_revision: pageRevision } : {}),
    source,
    ...(terminalView
      ? {
          printed: terminalView.printed,
          ...(terminalView.picture ? { picture: terminalView.picture } : {}),
        }
      : {}),
    ...(opened?.ok ? { opened: opened.data, route } : {}),
    ...(changed !== undefined ? { changed: changed.trim() } : {}),
    comments: comments.length,
    ...(network.length > 0
      ? {
          warnings: network
            .slice(0, 5)
            .map((n) => `line ${n.line}: ${n.what}; the App shows nothing from the network`),
        }
      : {}),
    message:
      formatShowMessage({
        terminalView,
        openedOk: opened?.ok === true,
        source,
        entry,
        fresh,
        unbound,
      }) + blank,
    ...(unbound
      ? { then_do: 'qualitylayer plan amend --by agent --note "<what changed and why>"' }
      : {}),
  })
}

async function resolveShowPage(ctx: Ctx, at: Where, name: string, flags: ArtifactFlags) {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const entryPage = pageOf(found.data.entry, flags.page)
  if (!entryPage.ok) return entryPage
  const entry = entryPage.data
  const { home, lasting } = found.data
  const route = artifactAppRoute(
    home.scope,
    home.scope === "task" && at.task !== null ? `${at.task.repoId}~${at.task.slug}` : at.repo.id,
    entry.file,
  )
  if (flags.open === true && route === null) return badArgs("This artifact has no valid App route")
  const closed = home.scope === "task" && at.task !== null && (await closedTask(ctx, at.task))
  return closed && flags.changed !== undefined
    ? badArgs("This task is closed; its artifacts are read-only. Show it without --changed.")
    : ok({ home, entry, lasting, route, closed })
}

export async function showCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  if (
    flags.changed === true ||
    (typeof flags.changed === "string" &&
      (flags.changed.trim() === "" || flags.changed.trim().startsWith("--")))
  ) {
    return badArgs('--changed needs a one-line change note: --changed "<what changed>"')
  }
  const target = await resolveShowPage(ctx, at, name, flags)
  if (!target.ok) return target
  const { home, entry, lasting, route, closed } = target.data
  const changed = typeof flags.changed === "string" ? flags.changed : undefined
  const stamp = lasting ? await stampFolder(lasting.dir) : null
  if (stamp && !stamp.ok) return stamp
  const plan = folderDoc("plan")
  const boundBefore =
    changed !== undefined && !lasting && at.task !== null
      ? await approvalCurrent(ctx, at.task, plan)
      : false
  const kept = await keepShown(ctx, home, entry, {
    ...{ lasting: lasting !== undefined, closed },
    ...(changed === undefined ? {} : { changed }),
  })
  if (!kept.ok) return kept
  const unbound = boundBefore && at.task !== null && !(await approvalCurrent(ctx, at.task, plan))
  return finalizeShow(
    ctx,
    at,
    { home, entry, lasting },
    {
      name,
      flags,
      route,
      shownUpdated: stamp?.ok ? stamp.data.mtimeMs : kept.data.updated,
      revision: lasting && stamp?.ok ? stamp.data.key : kept.data.revision,
      ...(lasting ? { pageRevision: kept.data.revision } : {}),
      unbound,
      version: kept.data.version,
    },
  )
}
