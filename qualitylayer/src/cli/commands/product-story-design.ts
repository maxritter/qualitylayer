// `product story design <ID>`: the design screen a story is linked to.

import {
  removeProductDesignLink,
  saveProductDesignLink,
  storyDesign,
} from "../../core/product/design-links.ts"
import { err, ok, type Result } from "../../ctx.ts"
import type { ProductCmdCtx } from "./product-subcommands.ts"

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

type Asked = { link?: { artifact: string; screenId: string }; remove: boolean }

/** `--artifact` with `--screen` links one, `--remove` unlinks it, neither shows it. */
function readAsked({ positional, flags }: ProductCmdCtx["parsed"]): Asked | null {
  const { artifact, screen } = flags
  const names = Object.keys(flags)
    .sort((a, b) => a.localeCompare(b))
    .join(" ")
  if (positional.length > 2) return null
  if (names === "") return { remove: false }
  if (names === "remove") return flags.remove === true ? { remove: true } : null
  if (names !== "artifact screen") return null
  return typeof artifact === "string" && typeof screen === "string"
    ? { link: { artifact, screenId: screen }, remove: false }
    : null
}

export async function storyDesignCmd(pc: ProductCmdCtx, id: string): Promise<Result<unknown>> {
  const asked = readAsked(pc.parsed)
  if (!asked)
    return bad(
      "usage: qualitylayer product story design <ID> [--artifact <name> --screen <id> | --remove]",
    )
  const read = await storyDesign(pc.ctx, pc.repo, id)
  if (!read.ok) return read
  const { current, story, links } = read.data
  const previous = links[story.id]
  const held = { contextId: current.source.contextId, sourceRevision: current.source.revision }
  if (asked.link) {
    const payload = { ...held, previous, ...asked.link }
    const saved = await saveProductDesignLink(pc.ctx, pc.repo, story.id, payload)
    return saved.ok ? ok({ story: story.id, design: saved.data }) : saved
  }
  if (!asked.remove) return ok({ story: story.id, design: previous ?? null })
  return previous
    ? unlink(pc, story.id, { ...held, previous })
    : bad(`Story ${story.id} has no linked design.`)
}

async function unlink(
  pc: ProductCmdCtx,
  story: string,
  held: Parameters<typeof removeProductDesignLink>[3],
): Promise<Result<unknown>> {
  const removed = await removeProductDesignLink(pc.ctx, pc.repo, story, held)
  return removed.ok ? ok({ story, design: null, removed: removed.data }) : removed
}
