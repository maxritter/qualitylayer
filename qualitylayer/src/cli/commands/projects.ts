// projects list · add · rename · hide · show: the repositories the App lists, with the ids other
// commands take. The App reads the same registration and the same look file, and shows a change at once.

import { resolve } from "node:path"
import { ownValue } from "../../core/own-value.ts"
import type { LookPatch } from "../../core/project-look.ts"
import { readLooks, setLook } from "../../core/project-look-store.ts"
import { shellQuote } from "../../core/shell.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { listProjects } from "../../server/api.ts"
import { chooseProjectFolder } from "../../server/projects.ts"
import { NO_REPOSITORY } from "../../server/projects-folders.ts"
import { strictArgs } from "./shared.ts"

const LIST = "qualitylayer projects list"
const ADD = "qualitylayer projects add <folder> [--init]"
const RENAME = 'qualitylayer projects rename <project> "<name>"'
const HIDE = "qualitylayer projects hide|show <project>"

export const PROJECTS_USAGE = `usage: ${LIST} · ${ADD} · ${RENAME} · ${HIDE}   (a project by its id, name or folder; --init makes an empty folder a Git repository)`

const bad = (message: string) => err({ code: "bad_args", message })

async function shownProjects(ctx: Ctx) {
  const { order, projects: looks } = await readLooks(ctx)
  const place = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length)
  return (await listProjects(ctx))
    .map(({ id, name, paths }) => ({
      id,
      name: looks[id]?.label ?? name,
      paths,
      hidden: looks[id]?.hidden === true,
    }))
    .sort((a, b) => place(a.id) - place(b.id))
}

async function listCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, LIST, { max: 0 })
  if (!parsed.ok) return parsed
  const projects = await shownProjects(ctx)
  const lines = projects.map(
    ({ id, name, paths, hidden }) => `${id}  ${name}  ${paths[0]}${hidden ? "  (hidden)" : ""}`,
  )
  return {
    ok: true,
    data: { projects },
    terminalText: lines.length > 0 ? lines.join("\n") : `No projects yet. Add one: ${ADD}`,
  }
}

const noRepository = (folder: string) =>
  `${folder} has no Git repository. Name a checkout, or make an empty folder one: qualitylayer projects add ${shellQuote(folder)} --init`

async function addCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, ADD, { switches: ["init"] })
  if (!parsed.ok) return parsed
  const [folder] = parsed.data.words
  if (!folder) return bad(`usage: ${ADD}`)
  try {
    const path = resolve(ctx.env.cwd(), folder)
    const { project, path: root } = await chooseProjectFolder(ctx, path, parsed.data.on("init"))
    return ok({ id: project.id, name: project.name, path: root, message: "Added." })
  } catch (cause) {
    const why = cause instanceof Error ? cause.message : "The folder could not be added."
    return bad(why === NO_REPOSITORY ? noRepository(folder) : why)
  }
}

/** Change how the App shows one project, named by its id, its name or one of its folders. */
async function look(
  ctx: Ctx,
  named: string,
  patch: LookPatch,
  message: string,
): Promise<Result<unknown>> {
  const all = await shownProjects(ctx)
  const folder = resolve(ctx.env.cwd(), named)
  const exact = all.filter(({ id }) => id === named)
  const [found, other] =
    exact.length > 0
      ? exact
      : all.filter(({ name, paths }) => name === named || paths.includes(folder))
  if (found === undefined) return bad(`No project ${named}. \`${LIST}\` shows them.`)
  if (other !== undefined) return bad(`Several projects are called ${named}. Name it by its id.`)
  const saved = await setLook(ctx, found.id, patch)
  if (!saved.ok) return saved
  return ok({
    id: found.id,
    name: saved.data.projects[found.id]?.label ?? found.name,
    hidden: saved.data.projects[found.id]?.hidden === true,
    message,
  })
}

async function renameCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, RENAME, { max: 2 })
  if (!parsed.ok) return parsed
  const [project, label] = parsed.data.words
  return project && label
    ? look(ctx, project, { label }, "Renamed in the App; its folder keeps its name.")
    : bad(`usage: ${RENAME}`)
}

const hiddenCmd = (hidden: boolean) => async (ctx: Ctx, args: string[]) => {
  const parsed = strictArgs(args, HIDE, {})
  if (!parsed.ok) return parsed
  const [project] = parsed.data.words
  return project
    ? look(ctx, project, { hidden }, hidden ? "Hidden in the App." : "Shown in the App.")
    : bad(`usage: ${HIDE}`)
}

const VERBS: Record<string, (ctx: Ctx, args: string[]) => Promise<Result<unknown>>> = {
  list: listCmd,
  add: addCmd,
  rename: renameCmd,
  hide: hiddenCmd(true),
  show: hiddenCmd(false),
}

export async function projectsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [verb = "list", ...rest] = args
  return ownValue(VERBS, verb)?.(ctx, rest) ?? bad(PROJECTS_USAGE)
}
