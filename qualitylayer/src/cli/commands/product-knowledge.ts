import {
  orNoProduct,
  productContext,
  productRead,
  productSearch,
} from "../../core/product/knowledge.ts"
import { err } from "../../ctx.ts"
import type { ProductCmdCtx } from "./product-subcommands.ts"

export const PRODUCT_READ_COMMANDS = ["context", "search", "read"] as const

export function isProductReadCommand(name: string | undefined) {
  return PRODUCT_READ_COMMANDS.some((command) => name === command)
}

export async function cmdProductContext({ ctx, repo, parsed }: ProductCmdCtx) {
  return orNoProduct(await productContext(ctx, repo, { query: parsed.positional.join(" ") }))
}

const flag = (value: string | boolean | undefined) =>
  typeof value === "string" ? value : undefined

export async function cmdProductSearch({ ctx, repo, parsed }: ProductCmdCtx) {
  const { flags, positional } = parsed
  const limit = flag(flags.limit)
  const found = await productSearch(ctx, repo, {
    query: positional.join(" "),
    kind: flag(flags.kind),
    relatedTo: flag(flags.related),
    limit: limit === undefined ? undefined : Number(limit),
    cursor: flag(flags.cursor),
  })
  return orNoProduct(found)
}

export async function cmdProductRead({ ctx, repo, parsed }: ProductCmdCtx) {
  const [ref] = parsed.positional
  if (!ref || parsed.positional.length !== 1)
    return err({ code: "bad_args", message: "Run product read <reference from product search>." })
  return orNoProduct(await productRead(ctx, repo, { ref, cursor: flag(parsed.flags.cursor) }))
}
