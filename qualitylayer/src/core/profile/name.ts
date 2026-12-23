// The name the person goes by on this machine: the one they set in Settings. The App's footer and
// the initials on the person's own comments show it.

import type { Ctx } from "../../ctx.ts"
import { readConfig } from "../config.ts"

/**
 * Who the person is, as their own comments show it: the name they set (maybe none). QualityLayer
 * holds no account, so there is no email to add; the field keeps the shape comment authors share.
 */
export async function profileOf(ctx: Ctx): Promise<{ name: string; email: string }> {
  return { name: (await readConfig(ctx)).profile.name.trim(), email: "" }
}

export async function personName(ctx: Ctx): Promise<string> {
  return (await profileOf(ctx)).name
}
