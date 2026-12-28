import type { Ctx } from "../../ctx.ts"
import type { FileIdentity } from "../../regular-file.ts"

type SourceWitness = { old: { mode: string; blob: string }; file?: FileIdentity }
const witnesses = new WeakMap<Ctx["git"], Map<string, SourceWitness>>()
const key = (root: string, path: string, stamp: string) => `${root}\0${path}\0${stamp}`

/** Retain only this inventory, including its files beyond the patch cache's size limit. */
export function beginSourceInventory(ctx: Ctx) {
  witnesses.set(ctx.git, new Map())
}

/** Request-local Git seams keep source witnesses separate from cached/public Review DTOs. */
export function rememberSource(
  ctx: Ctx,
  root: string,
  path: string,
  stamp: string,
  witness: SourceWitness,
) {
  let kept = witnesses.get(ctx.git)
  if (!kept) {
    kept = new Map()
    witnesses.set(ctx.git, kept)
  }
  kept.set(key(root, path, stamp), witness)
}
