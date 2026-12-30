// What every record of a live session is written and read with.

import type { Ctx } from "../../ctx.ts"

export const str = (value: unknown): string => (typeof value === "string" ? value : "")
/** A file name from a tool call id: only the characters a name may hold. */
export const safeName = (id: string): string => id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80)

export async function readJson<T>(ctx: Ctx, path: string): Promise<T | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as T
  } catch {
    return null
  }
}

export const write = (ctx: Ctx, path: string, value: unknown) =>
  ctx.fs.atomicWrite(path, `${JSON.stringify(value)}\n`)
