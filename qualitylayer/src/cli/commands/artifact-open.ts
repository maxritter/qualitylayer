// `qualitylayer artifact open`.

import { basename } from "node:path"
import { registerProject } from "../../core/task/store.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { appCmd, artifactAppRoute } from "./app.ts"
import { blankNotice } from "./artifact-blank.ts"
import {
  type ArtifactFlags,
  badArgs,
  locateArtifact,
  pageOf,
  type Where,
} from "./artifact-shared.ts"

function openRouteFor(
  at: Where,
  scope: "task" | "project",
  file: string,
  flags: ArtifactFlags,
): Result<string> {
  if (flags.section === true) return badArgs("--section needs an exact section id or label")
  const route = artifactAppRoute(
    scope,
    scope === "task" && at.task ? `${at.task.repoId}~${at.task.slug}` : at.repo.id,
    file,
    flags.section,
    typeof flags.query === "string" ? flags.query : undefined,
  )
  return route ? ok(route) : badArgs("This artifact page or section has no valid App route")
}

export async function openCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const selected = pageOf(found.data.entry, flags.page)
  if (!selected.ok) return selected
  const route = openRouteFor(at, found.data.home.scope, selected.data.file, flags)
  if (!route.ok) return route
  if (found.data.home.scope === "project") await registerProject(ctx, at.repo)
  const [opened, blank] = await Promise.all([
    appCmd(ctx, [
      ...(flags.browser === true ? ["pair"] : []),
      route.data,
      ...(flags["no-open"] === true ? ["--no-open"] : []),
    ]),
    blankNotice(ctx, at, { home: found.data.home, entry: selected.data }),
  ])
  if (!opened.ok) return opened
  return ok({
    artifact: name,
    file: selected.data.file,
    page: basename(selected.data.path),
    ...(flags.section === undefined ? {} : { section: flags.section }),
    ...(typeof flags.query === "string" ? { query: flags.query } : {}),
    route: route.data,
    opened: opened.data,
    message: `${flags["no-open"] === true ? "Prepared a link to" : "Opened"} the requested artifact page. The viewer jumps to an exact section match, first showing the declared state that section belongs to, and reports missing or ambiguous sections.${blank}`,
  })
}
