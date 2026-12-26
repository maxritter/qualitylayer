// Two people with a computer each: a home, a repository and the same stand-in for ShipStatic.

import type { Ctx } from "../../src/ctx.ts"
import type { shipstatic } from "./shipstatic.ts"
import { world } from "./stopWorld.ts"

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
