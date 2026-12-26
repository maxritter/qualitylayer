// Two people with a computer each: a home, a repository and the same stand-in for ShipStatic.

import { type Bundle, contentDigest, sha256, textFile } from "../../src/core/share/bundle.ts"
import type { ShareOver } from "../../src/core/share/types.ts"
import type { Ctx } from "../../src/ctx.ts"
import { openShared } from "../../src/server/open-shared.ts"
import type { shipstatic } from "./shipstatic.ts"
import { unwrap, type World, world } from "./stopWorld.ts"

export const withEnv = (ctx: Ctx, extra: Record<string, string>): Ctx => ({
  ...ctx,
  env: { cwd: ctx.env.cwd, get: (name) => extra[name] ?? ctx.env.get(name) },
})

export async function person(
  ship: ReturnType<typeof shipstatic>,
  extra: Record<string, string> = {},
) {
  const made = await world()
  return { ...made, ctx: withEnv(made.ctx, { ...ship.env, ...extra }) }
}

export const stdin = (text: string) => async () => new TextEncoder().encode(text)

/** The link of a reply, and everything else it said. */
export type Shared = {
  url: string
  ends: string
  password?: string
  version: number
  holds: string
  warning?: string
}

/** A small page that says `words`. */
export const page = (words: string, title = "Tide") =>
  `<!doctype html><html><head><title>${title}</title></head><body><h1>${words}</h1></body></html>`

/** What somebody shared, as it is read from their page. */
export const made = (over: Partial<Bundle> = {}): Bundle => ({
  ...{ kind: "artifact", shape: "page", title: "Tide", purpose: "", entry: "index.html" },
  sharedAt: 1,
  lineage: { id: crypto.randomUUID(), revision: sha256("1"), ancestors: [], round: 1 },
  files: [textFile("index.html", page("Tide"))],
  ...{ canvases: [], documents: [], designs: [], comments: [], omitted: [] },
  ...over,
})

/** The version after `bundle`. */
export const later = (bundle: Bundle, over: Partial<Bundle>): Bundle => {
  const next = { ...bundle, ...over }
  const { id, revision, ancestors, round } = bundle.lineage
  return {
    ...next,
    lineage: {
      id,
      revision: sha256(`${revision}${contentDigest(next)}`),
      ancestors: [revision, ...ancestors],
      round: round + 1,
    },
  }
}

export const homeOf = (w: World) => ({
  ...{ scope: "project" as const, root: w.cwd, repoId: w.repo.id },
})

export const open = (w: World, bundle: Bundle | null, over?: ShareOver, as = "page" as const) =>
  openShared(
    w.ctx,
    { repo: w.repo, home: homeOf(w) },
    { page: page("shown"), bundle, bytes: 1 },
    { as, ...(over ? { over } : {}) },
  )

export async function opened(w: World, bundle: Bundle | null, over?: ShareOver) {
  const result = unwrap(await open(w, bundle, over))
  if (result.kind !== "artifact") throw new Error("Not an artifact")
  return result
}
